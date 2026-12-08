# Self-hosted shared records

The optional Node service stores incident backups and privacy workspaces for teams. Deploy it on an organisation-controlled HTTPS origin. Public practice and the static Breach Guide build continue to work independently. Staff download a single case or workspace, edit it locally in the existing app, then upload their revision.

For company assessments, **Open company readiness workspace** launches `/assessment/`, where the assessment and inventory forms save directly to the service. It includes onboarding, guided questions, the readiness dashboard, improvement plans, departmental assignments and authenticated discussion. Save a completed form and check the confirmed revision before closing the page. Concurrent writes produce a conflict and preserve the local draft for download and reconciliation; they never silently replace a newer server revision. The application build now produces `dist/shared/assessment.js` and `dist/shared/assessment.css` alongside the static application and core library.

## Configure and run

For live onboarding, offboarding and record/department access, use the [staff access policy](ACCESS.md).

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

The shared home page also provides **Downstream actions**. Configure scoped listmonk or TSI mappings, queue one instruction, obtain independent approval, and reconcile provider receipts from this page. See the [downstream operator guide](../docs/PROVIDERS.md).

### Workspace API

The service exposes its versioned API on the same HTTPS origin as the operator interface. Certificate mapping supplies the tenant and role on every request. Clients send `X-Workspace-Client: 1`. The shared interface uses these endpoints. Existing integrations can continue to use the original `/api/records` and `/api/history` endpoints with their original response formats.

| Method | Endpoint | Response or action |
| --- | --- | --- |
| GET | `/api/v1/records` | Record metadata, tenant, role, upload limit and next cursor |
| GET | `/api/v1/identity` | Certificate-mapped actor, tenant, role and fingerprint |
| GET | `/api/v1/history` | Verified change events in ascending sequence and next cursor |
| GET | `/api/v1/records/{id}` | Current revision, policy metadata and decrypted backup |
| PUT | `/api/v1/records/{id}` | Save a validated incident or privacy workspace |
| POST | `/api/v1/records/{id}/{hold,release,retain,purge}` | Apply the custodian's decision to the reviewed revision |
| GET | `/api/v1/records/{id}/assessment-review` | Assessment content, outstanding checks, authenticated identity and review receipts |
| POST | `/api/v1/records/{id}/assessment-review` | Record an independent review against the quoted revision |
| GET | `/api/v1/records/{id}/discussion` | Authenticated comments for a privacy workspace, including actor, certificate, time and revision |
| POST | `/api/v1/records/{id}/discussion` | Append a comment using `assessmentId`, `questionId` and `text`; author and time are assigned by the service |

Collections default to 50 items. Set `?limit=25` for another page size from 1 through 100. Send the returned `nextCursor` as `after` with the next request. A null cursor marks the end. Records sort by UUID and events by sequence. Each page reflects committed data at read time. Refresh the first records page to revisit an active list after concurrent changes.

Writes require JSON and a quoted `If-Match` revision. Use `"0"` to create a fresh UUID. On HTTP 409, retrieve the latest revision and reconcile the changes. Successful API responses include a `Server-Timing` duration for request handling in milliseconds. Time spent establishing TLS and transferring the response is measured separately by the caller.

When upgrading an existing shared database, take an encrypted backup and stop all old service processes before starting the new version. Startup verifies the encrypted audit history and rebuilds an indexed lookup of retired references. Give startup time to verify large histories. For rollback, stop all newer writers before switching binaries. Both versions use the original record and event formats.

Each open database connection also builds its own in-memory record-history index during the startup verification pass. The index holds a keyed record identifier, action and sequence for each event. Budget memory proportional to ledger size for each open connection. SQLite keeps its temporary tables in memory so routing metadata stays out of SQLite temporary files. Single-record operations and case-scoped history pages select matching sequences, then authenticate those events and check their immediate predecessors. A connection verifies new events written by another process before serving an indexed read or appending an event. After an idle period, its first request therefore includes catch-up time. Encrypted backups contain the authoritative ledger, from which a restored service rebuilds this index.

### Access

- Readers can list and download records and review the tenant's change history.
- Editors can also create shared records and save revisions.
- Reviewers can read records and record independent assessment decisions; they cannot upload content or change retention.
- Editors, reviewers and custodians can post authenticated discussion comments; readers can view them.
- Custodians can also set retention deadlines, place or release a hold, and purge eligible expired records.

Every record has a generated ID and revision. Downloading returns both and a standard backup file. Preserve the revision reference with your checkout. An upload referencing a stale revision is rejected. Download the newer copy and reconcile the changes before resubmitting. Cross-tenant lookup uses the tenant assigned to the client certificate.

Discussion POST requests also require a quoted `If-Match` revision and advance the revision atomically. They append a `team_comment` audit event without changing the workspace payload. Unknown questions, forged author/time fields, held records and stale revisions are rejected. Each record supports up to 200 comments of 2,000 characters each. GET returns those comments from the verified audit chain. Discussion preserves content approvals. An edit to a reviewed assessment or its dependencies invalidates its scoped approval. Use certificate roles, tenant mappings and the case or department grants in `ACCESS.md` to control access.

A hold freezes content changes and purge. A custodian records the authority reference when changing retention or hold state. Purge requires a matching revision, expiry and release of any hold. The service stores sealed record content with AES-256-GCM, binding tenant, record ID, revision and policy metadata. Change events record the actor, certificate fingerprint, time and reference, with encrypted bodies linked in sequence. The service verifies stored chains and live revisions when it opens the database. Opaque record references and storage indices remain visible to filesystem administrators. A privileged administrator able to replace the database with an old valid snapshot can roll it back. Use independent protected backups and external checkpoints to detect and recover from that scenario.

### Affected-person notice delivery

In the shared service, select an incident and open **Notice delivery**. A configured route binds an exact recipient cohort, language, channel and count to reviewed affected-person wording. A different authorised reviewer approves the saved wording and scope before a staff member dispatches it. Review delivery and failure counts in the incident after the provider confirms its final receipt. A timed-out dispatch uses read-only reconciliation. Board submissions stay with the designated manual channel. See the [provider contract](../docs/NOTICE-DELIVERY.md).

### Authenticated assessment review

Add a certificate principal with `"role": "reviewer"` for each independent reviewer. A custodian may also review, but both their actor name and certificate must differ from the last person who changed that round or its dependent processing records. Actor comparisons ignore case and surrounding whitespace; map an individual's certificates to a consistent actor name. No identity is accepted from the uploaded workspace or review request.

Select a privacy workspace and click **Load assessment for review**. Inspect the stored scope, evidence references, control results and blockers. The reviewer must obtain and inspect the referenced evidence through the organisation's approved repository; a recorded file fingerprint does not prove the file's truth or availability. Enter a conclusion and choose **Approve recorded assessment** or **Request changes**. Approval requires all assessment blockers to be resolved. Requests for changes can be recorded for an incomplete round. Holds block both decisions.

The POST body has exactly `assessmentId`, `decision` (`approve` or `changes_requested`) and `note`. Supply the revision shown by GET in the quoted `If-Match` header. The service derives actor, certificate fingerprint and time, computes a versioned SHA-256 digest of the assessment, including its evidence, inventory, organisation-wide obligations and related operational records, and appends an `assessment_review` event while advancing its revision. A stale revision returns 409. Reviewers cannot overwrite the assessment content.

The GET response returns receipts with a `current` flag. A new receipt includes its projection version, scoped digest, last scope-changing revision, full-workspace hash and reviewed revision. Edits to a different round and identical uploads preserve the decision. Changing or removing this round or its dependencies, superseding the decision or failing current approval checks invalidates it. Restoring an older copy does not revive its approval. Earlier whole-workspace receipts keep their original rules, including invalidation by any later upload. Loading review history verifies the tenant's audit chain. Downloaded receipts are editable JSON copies: verify them against the live service. They are not standalone digital signatures. Keep the protected audit backups and external checkpoints described above.

Rebuild the core library before starting the updated service. Old assessment rounds remain readable; a round must use the current catalogue for a new authenticated approval. No backend connection or credentials are added to the static application.

## Backup and recovery

Use `node --experimental-sqlite shared/backup.mjs backup records.sqlite snapshot.enc backup.hex` to take an encrypted, consistent snapshot. Run `node --experimental-sqlite shared/backup.mjs restore snapshot.enc restored.sqlite backup.hex storage.hex` to authenticate and verify it in a new database. Both commands require a fresh destination path. Point a separate test instance at the restored file, then check one record, its hold or expiry, and its change history before performing an operational cutover. Apply your retention policy to all backup copies and temporary local downloads. Practise recovery with your organisation's operators and keys before live use.

## Verification

`npm run test:shared` exercises two isolated tenants using temporary certificates issued for the test, real mutual-TLS requests, reader/editor/custodian permissions, concurrent updates, retention, holds, encrypted backup and restoration. It requires OpenSSL in PATH. Independent operational and production security review remain release tasks.
