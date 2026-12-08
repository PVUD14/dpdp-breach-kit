# Hosted Data Principal portal

The optional portal runs on its own HTTPS origin. A signed-in person can read current purpose notices, choose or withdraw consent, submit a rights request or grievance, and read its status and the organisation's private reply. The portal displays downstream withdrawal progress from the existing consent delivery register. Staff process cases in the same privacy workspace. Save the staff response to that workspace for the individual to see it. Withholding, objecting to, or resolving a request remains a staff decision.

## Configure

Create and save a privacy workspace in the shared service, populate its inventory, and issue the purpose notices with their scope snapshots. Keep the workspace UUID. Give the portal a dedicated shared-service editor certificate, restricted to this workspace through its `records` grant. A separate portal deployment and gateway identity represent each tenant. The portal reads and writes the workspace through its authenticated revision-checked API.

Place the following configuration, certificate files and policy under the organisation's private configuration directory. All filenames resolve relative to the JSON. The configured grievance period is the organisation's published period. List the exact service IDs whose current notices may appear to users.

```json
{
  "host": "127.0.0.1", "port": 8444,
  "tlsCert": "portal.pem", "tlsKey": "portal.key", "clientCA": "portal-client-ca.pem",
  "policyFile": "person-access.json",
  "workspaceOrigin": "https://shared.example.org", "workspaceId": "REPLACE_WITH_WORKSPACE_UUID",
  "workspaceCA": "shared-server-ca.pem", "workspaceCert": "portal-editor.pem", "workspaceKey": "portal-editor.key",
  "serviceIds": ["customer-marketing"], "grievanceDays": 30
}
```

Build the application and run `npm run portal -- /private/config/person-portal.json`. Visit the configured portal origin with an enrolled client certificate, or put it behind the company's authenticated identity proxy. Restart to change the upstream/workspace binding or TLS keypair.

## Identity and representation

The access policy is read on every request. Replace it atomically when enrolling or revoking an identity. Invalid or unavailable policy prevents access. Fingerprints are SHA-256 of the client certificate. Subjects must be stable opaque company account references (1–120 letters, digits, hyphens or underscores).

```json
{
  "identities": [{"fingerprint": "INDIVIDUAL_CERT_SHA256", "subject": "pilot-customer"}],
  "proxyFingerprints": ["AUTHENTICATING_PROXY_CERT_SHA256"],
  "delegations": []
}
```

For company sign-in, configure the organisation's identity proxy to authenticate the session before **every** forwarded request. Have it discard any incoming `X-Portal-Subject` and set exactly one header of that name from the verified immutable account reference. The proxy presents its own allowlisted client certificate and verifies the portal server's certificate. Configure its session expiration, logout, rate limits and revocation using the company's identity provider. The portal accepts a subject header only on a connection from an explicitly pinned, CA-trusted proxy. Individual certificates are bound to their own account. Keep the staff API on its separate private origin.

For an activated nominee, guardian or other representative, verify their authority through the organisation's process, then create a delegation with `actor`, `subject`, `role` (`nominee`, `guardian` or `representative`), boolean `rights` and `consent` permissions, a nonempty `reference` to the reviewed authority, and `begins` / `expires` timestamps in ISO UTC with milliseconds. Rights permission includes submitting requests and reading the subject's cases and replies. Keep it enabled only for the scope of an approved delegation. A submitted nomination creates a case for review; it grants no access. Remove the policy entry to revoke it. The portal records the acting account and authority reference when a representative submits a case.

## Pilot exercise

Use fictional accounts to grant two purposes and withdraw one, verify the returned reference, record one pending and one confirmed destination outcome, and refresh the individual view. Submit a grievance, open and verify it as staff, save a response with a business contact, then sign back in as the individual. Verify a separate account cannot read that response. Check delegate expiry and removal with the same open browser. Verify the deployment's identity mapping with the organisation's own IdP and demonstrate the journey with mobile, keyboard and screen-reader users before the live pilot.

`tests/portal.test.mjs` exercises two real loopback HTTPS services with temporary certificates and a synthetic enrollment. It verifies notice filtering, private replies, two independent purposes, consent withdrawal, duplicate submissions, direct and proxy identities, delegation scope, revocation, and persistence in the canonical workspace. Browser checks exercise the public forms, navigation and status messages. These gates can run without an organisation account.
