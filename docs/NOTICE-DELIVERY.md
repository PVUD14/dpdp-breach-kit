# Affected-person notice delivery

The shared staff service can hand an independently approved notice to an organisation's delivery service. The organisation maintains the recipient list at that service. Install a binding only after the owner has checked the frozen cohort, count, language, channel and endpoint. The application sends the reviewed wording and an opaque cohort identifier. Board submissions use the existing manual correspondence register.

Set `noticeDeliveryFile` in the shared service configuration to a JSON file relative to that configuration. Supply its bearer credential through the named environment variable on the staff server. An omitted file leaves delivery unavailable. A fictional configuration is shown below.

```json
{
  "routes": [{
    "tenant": "fictional", "recordId": "bb1cfa40-28ec-4dfe-91fb-7c81644e813a",
    "routeId": "support-mail", "group": "Support accounts", "channel": "email",
    "language": "English", "cohort": "exercise-group", "cohortVersion": "3",
    "targeted": 3, "baseUrl": "https://transport.example.invalid/api",
    "tokenEnv": "DPDP_NOTICE_TRANSPORT_TOKEN"
  }]
}
```

## Transport contract

The delivery service must perform three checks atomically before releasing a notice. It verifies the bearer credential and authorised cohort, checks that the immutable cohort version still contains the approved number of recipients, and reserves the idempotency key. Repeating the same key and content must retrieve the same dispatch. Reusing a key for different content must fail. HTTPS is required for a remote service. HTTP is supported on loopback for fictional exercises. Redirects are refused.

The application issues `PUT {baseUrl}/deliveries/{key}` with JSON fields `key`, `cohort`, `cohortVersion`, `targeted`, `noticeId`, `version`, `language`, `wordingHash` and `wording`. The hash is lowercase SHA-256 of the UTF-8 wording. The service returns 200, 201, 202 or 204 after accepting the handoff.

The application reads the receipt using `GET` at the same URL. A final receipt echoes every submitted field except the wording and adds `state: "complete"`, an opaque `reference` and an `outcome` object. The object contains `targeted`, `delivered`, `failed`, `retries`, `firstSentAt` and `at`. Both timestamps use UTC with milliseconds. The counters represent people in the frozen cohort. Delivered plus failed must equal targeted. Retries count additional attempts. A final receipt can list failed deliveries. Staff can review those counts in the incident delivery register.

Keep an operation pending while delivery is in progress. After a timeout or unexpected receipt, staff can request readback with the same key. Check the transport ledger before deciding how to follow up unresolved people. The gateway never interprets an accepted handoff as final delivery.
