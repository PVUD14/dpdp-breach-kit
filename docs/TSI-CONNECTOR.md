# TSI withdrawal handoff

Use this connector with an organisation-controlled TSI installation and a trusted operator. The public application continues to work locally. The adapter targets the [TSI client API at commit 705321b](https://github.com/tsi-coop/tsi-dpdp-cms/blob/705321b6b075df747f0866f0361d313d9a3bb5b8/docs/api/openapi.yaml). It uses a single policy and purpose for each withdrawal.

1. In **Privacy operations → Purpose notices and consent**, record the verified withdrawal. Select its receiving system and download the scoped TSI withdrawal.
2. In an operator-only directory, configure the TSI endpoint and an explicit mapping from the kit’s inventory purpose ID to the TSI policy and purpose IDs. The destination must match the receiving system selected in the app.

```json
{
  "baseUrl": "https://tsi.example.org",
  "destination": "TSI CMS",
  "purposes": {
    "local-purpose-id": { "policyId": "customer-policy", "purposeId": "marketing" }
  }
}
```

3. Supply the application credentials through the operator environment variables `TSI_API_KEY` and `TSI_API_SECRET`. Confirm that the exported event still reflects the principal’s latest decision in both systems. Apply a fresh handoff once.

```sh
node scripts/tsi-withdrawal.mjs apply tsi-withdrawal.json operator-config.json tsi-receipt.json
```

4. The adapter reads the provider record back and checks the subject, policy, purpose and withdrawn status. In the local consent module, import the resulting confirmation. This records the TSI outcome for one destination. Other systems and erasure tasks have their own outcomes.
5. After a timeout or interrupted operation, reconcile the TSI history before resending. For an existing provider record, use its reference to verify the outcome without issuing a second withdrawal.

```sh
node scripts/tsi-withdrawal.mjs verify tsi-withdrawal.json operator-config.json recovered-receipt.json EXISTING-TSI-RECORD-ID
```

The adapter reserves the output filename before sending and refuses to overwrite it. Keep the mapping and credentials out of the public app. Test the mapping with a synthetic account on your own deployment before operational use.
