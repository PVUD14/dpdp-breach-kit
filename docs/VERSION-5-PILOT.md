# Version 5 fictional pilot

Use the `version-5` branch to rehearse one customer-support service with two separate consent purposes. The automated exercises create fictional records, temporary identities, isolated storage and loopback services. An organisation can run them before selecting its identity provider, CRM or processor.

## Reproduce the engineering checks

Use Node 22.13 or later, npm and OpenSSL. Browser checks need Chrome, Chromium or Edge. Record the output of `git rev-parse HEAD` and run each command from the repository root. On Windows, make OpenSSL available on PATH so the mutual-TLS exercises run.

```sh
npm ci
npm run check
npm run typecheck
npm run build
npm test
npm run test:shared
node scripts/check-network.mjs
npm run perf:api
npm run perf:assessments
npm run perf:browser
```

The build creates the shared staff assets and the separate offline app. The browser suite checks both the staff and individual interfaces. CI repeats the journeys under a repository subpath. The performance report describes the fixtures, user counts and timings. [Performance report](PERFORMANCE.md)

| Phase | Fictional exercise | Evidence to inspect |
| --- | --- | --- |
| Access and recovery | Give an editor access to a single case, remove that grant while the connection is open, and recover the held record in a fresh encrypted store. | Requests after revocation lose access. The restore retains the expected revision, hold and audit history. Inspect the test and operating procedure. [Service tests](../tests/shared-operations.mjs) · [Recovery tests](../tests/service-operations.test.mjs) · [Operator guide](../ops/README.md) |
| Individual portal | Grant two purposes, withdraw one, open a grievance and read the organisation's private reply. Exercise a second identity and a revoked delegate. | The unrelated purpose stays active. Only the authorised individual or an approved delegate can read the case. [Portal test](../tests/portal.test.mjs) · [Portal setup](PORTAL.md) |
| Downstream action | Queue the withdrawn purpose, approve it as a different staff identity, then exercise a provider outage and reconcile the receipt. | Compare the destination, purpose and receipt with the saved instruction. Confirm the mutation count and the portal's destination status after readback. [Execution tests](../tests/execution.test.mjs) · [Worker exercise](../tests/connector-service.mjs) · [Provider setup](PROVIDERS.md) |
| Assessment | Link an evidence version to a finding. Edit an unrelated round after review, then edit the scoped evidence. Use two sessions to compare overlapping and disjoint edits. | The earlier scoped decision survives the unrelated edit and reopens after its evidence changes. Overlapping drafts remain available for manual reconciliation. [Approval tests](../tests/scoped-assessment.test.mjs) · [Merge tests](../tests/workspace-merge.test.ts) · [Assessment guide](ASSESSMENT.md) |
| Breach response and sources | Exercise a reviewed affected-person notice against a frozen test cohort. Interrupt delivery acknowledgement and request readback. Assign a source amendment, retest its mapped control and record the inspected template version. | Check the independent approver, wording hash, targeted/delivered/failed counts and provider reference. The Board correspondence register uses manual filing evidence. Check the source-change queue, due reminder and linked resolution evidence. [Delivery tests](../tests/notice-delivery.test.mjs) · [Transport contract](NOTICE-DELIVERY.md) · [Source review tests](../tests/sourceImpact.test.ts) |
| Load and recovery | Run the virtual-user stages and browser journeys; inspect the highest concurrency stage, saved revisions and audit counts. Perform the isolated backup/restore drill. | Record p95 latency per operation, cold/warm page load, conflicts, errors, recovered revision, elapsed recovery time and archive verification result. [Performance report](PERFORMANCE.md) · [Recovery procedure](../ops/README.md#backup-recovery-and-key-custody) |

The upstream adapter jobs also start temporary listmonk and TSI installations. Their GitHub Actions logs identify the tested upstream build and the withdrawal and readback results. [listmonk run](https://github.com/PVUD14/dpdp-breach-kit/actions/runs/48044360492) · [TSI run](https://github.com/PVUD14/dpdp-breach-kit/actions/runs/48044360445)

## Organisation pilot evidence

The following checks remain open. Keep the evidence in the organisation's approved repository. Use the build commit, exercise date, participant role, scenario, observed outcome, evidence version, unresolved issue and follow-up owner for each entry. Record references and aggregate timings in the assessment.

| Participant | Exercise and evidence needed |
| --- | --- |
| Privacy and legal reviewer | Verify the applicable official instruments and Board filing route. Review a source-change record and the generated English notices. Record the authoritative source versions, findings and decision. |
| Fluent language reviewer | Compare the Hindi and English affected-person notices using the same fictional incident. Record what the reader should do, any change in meaning and the version reviewed. |
| First-time operator | Start a fictional incident, identify missing facts and find their due action without coaching. Capture successful tasks, completion time, mistakes and points where help was needed. |
| Screen-reader and keyboard participants | On desktop and mobile, find a purpose notice, withdraw consent, navigate to a private reply, and recover from a validation error. Record operating system, browser, assistive technology, spoken labels, focus behaviour and observed barriers. |
| Platform owner and service owners | Select sandbox identity, CRM, processor and delivery systems. Verify revocation, cohort definitions, scoped writes, receipt recovery and restore with their actual operators. Record sandbox identifiers, measured service and recovery targets, and the release decision. |

No company sandbox or independent reviewer was available for the preview. The source, language and accessibility checklist provides a place to record those reviews when participants are available. [Human verification checklist](VERIFICATION.md)
