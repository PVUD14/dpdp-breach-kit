# Staff and record access

For live staff administration, replace the inline `principals` property of the service config with `"accessFile": "staff.json"`. Set the file permissions so only access administrators can edit it. The service account needs read access. This file is shared by every service process using the same policy. Keep a reviewed, recoverable copy alongside service configuration.

```json
{
  "principals": [
    {
      "fingerprint": "REPLACE_WITH_HR_CLIENT_CERTIFICATE_SHA256",
      "actor": "hr-coordinator",
      "tenant": "company",
      "role": "editor",
      "departments": ["HR"]
    },
    {
      "fingerprint": "REPLACE_WITH_REVIEWER_CLIENT_CERTIFICATE_SHA256",
      "actor": "independent-reviewer",
      "tenant": "company",
      "role": "reviewer",
      "records": ["REPLACE_WITH_CASE_UUID"]
    }
  ],
  "departments": [
    {"tenant": "company", "name": "HR", "records": ["REPLACE_WITH_CASE_UUID"]}
  ]
}
```

Use a real lowercase UUID for each record reference. Get the SHA-256 fingerprint from the organisation-issued client certificate. Each certificate has one tenant and role. Explicit case grants and grants from that tenant's departments are combined. A principal with no grants can open the service but sees no records. To give an operator whole-tenant record access, explicitly set `"tenantWide": true`. Record access never upgrades the configured reader, editor, reviewer or custodian role. Legacy inline mappings retain their original tenant-wide defaults and restart-based configuration workflow.

Create a case with a tenant-wide editor and grant its UUID, or pre-allocate the UUID in the policy before a scoped editor creates it via the API. A record is the access boundary: everyone granted an assessment workspace can read its contents. Use separate workspace records for departments requiring confidential material and grant the independent reviewer the specific records under review. Assignment labels inside an uploaded assessment do not grant access.

For onboarding, add a verified certificate fingerprint with the required grants. For transfer, edit the department or case grants. For offboarding or a lost certificate, remove its mapping and revoke the certificate in the organisation's certificate authority. For emergency suspension use `{"principals":[]}`. Write a complete replacement document to a protected sibling file, then atomically rename it over `staff.json`. Every request reads the current policy, including requests on an existing TLS connection. A permission change during an upload requires a fresh submission. A missing or malformed policy suspends access until fixed. Reissue/revoke all affected mappings on each instance if policies are maintained on separate hosts.

Record lists and audit histories show the cases currently granted to each principal. The audit sequence is tenant-wide, so scoped histories can contain gaps in sequence numbers. Downloaded copies already in someone's possession fall under the organisation's device and retention policies. For each access review, reconcile certificate ownership, departments, case exceptions, monitoring access and tenant-wide assignments with the approved staff roster. Preserve approvals and policy changes in the organisation's controlled configuration history.
