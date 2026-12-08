# Downstream instructions

The optional shared-service queue handles one reviewed instruction for one mapped account, purpose and destination. The listmonk adapter supports list withdrawal, subscriber display-name correction and an explicitly scoped subscriber erasure. The TSI adapter supports a single-purpose consent withdrawal. Provider credentials stay on the shared-service host.

## Configure the pilot

Add `"providersFile": "providers.json"` to the shared service configuration. Keep this file private, outside web-served directories. Each binding names the shared tenant and workspace UUID, the exact destination from the processing inventory, the platform, explicit purpose mappings and account references. The following template uses placeholders. Substitute the real workspace and subscriber UUIDs before starting. Supply credentials to the service through its secret environment, with the names configured below. Restart the service after changing mappings.

```json
{
  "destinations": [
    {
      "tenant": "pilot", "workspaceId": "WORKSPACE_UUID", "destination": "Marketing system",
      "type": "listmonk", "baseUrl": "https://marketing.example.org",
      "usernameEnv": "PILOT_MARKETING_USER", "tokenEnv": "PILOT_MARKETING_TOKEN",
      "purposes": {"marketing": {"listId": 7}},
      "subjects": {"customer-account": {"id": 12, "uuid": "SUBSCRIBER_UUID"}}
    },
    {
      "tenant": "pilot", "workspaceId": "WORKSPACE_UUID", "destination": "Consent processor",
      "type": "tsi", "baseUrl": "https://consent.example.org",
      "keyEnv": "PILOT_TSI_KEY", "secretEnv": "PILOT_TSI_SECRET",
      "purposes": {"marketing": {"policyId": "crm-policy", "purposeId": "marketing-offers"}},
      "subjects": {"customer-account": "processor-account"}
    }
  ]
}
```

The listmonk adapter checks both the numeric ID and subscriber UUID. Unsubscribe acts on the single mapped list and verifies its resulting subscription status. A new subscribed purpose uses a different list ID. For subscriber-level correction or erasure, enable `"exclusive": true` on the purpose only when the provider dataset and subscriber lifecycle are controlled exclusively for it. Give this operator full visibility of this dedicated dataset's lists; ensure other systems cannot concurrently add memberships during these operations. The adapter verifies the subscriber has exactly the mapped membership before issuing a change. A correction changes only the reviewed name. An erasure records an opaque binding proof before it sends the delete. Post-delete confirmation requires that proof and the provider's specific subscriber-not-found response. An ambiguous, unfamiliar or localised response leaves the job for reconciliation. Rotate tokens after reconciling outstanding destructive instructions; rotating the token invalidates prior binding proofs.

## Queue and review

1. Open **Downstream actions** on the shared service home page. Select the workspace, then **Load actions for selected workspace**. The service derives choices from the stored workspace and configured bindings. The source must remain current. For a correction, inspect the original verified request and enter the approved display name.
2. An editor queues the instruction. A different reviewer or custodian inspects the account, purpose, destination and proposed action before approving. Cancel an unstarted instruction if these do not match the intended change.
3. An editor selects **Send approved instruction**. The service records an in-flight claim and rechecks current authorisation immediately before the provider mutation. A held or superseded action cannot start. Successful readback stores a per-destination receipt. Repeat the journey for each outstanding destination.
4. If execution is interrupted or the provider becomes unavailable, reopen the workspace and use **Check provider outcome**. For TSI, provide the original provider record reference if the service did not receive it. The adapter verifies the stored subject, policy and withdrawn purpose plus the provider's current consent decision. Reconcile a stranded running attempt after its two-minute reservation. An unknown outcome remains open. A confirmed absence of the intended effect can return an eligible job to approved for a deliberate retry.

Verify one withdrawal while a second purpose stays enabled. Include provider unavailability and a hold in the deployment exercise. Operator evidence, organisation access and real provider mapping remain part of that pilot. The provider API contracts are documented in the [listmonk subscriber API](https://listmonk.app/docs/apis/subscribers/) and [TSI operator guide](TSI-CONNECTOR.md).
