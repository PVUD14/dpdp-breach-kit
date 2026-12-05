# DPDP requirements review of the application

Review date: **5 December 2026 (India)**. Repository: `PVUD14/dpdp-breach-kit`, local `version-2`, base commit `501d097`, including the current uncommitted implementation. Assessment catalogue: `2026-12-05.2`.

This section records the original review. The implementation follow-up at the end describes the subsequent changes in catalogue `.3`; original observations and probe results below refer to `.2`.

**Conclusion: partial coverage.** The application is useful for collecting readiness evidence and coordinating improvements. It does not yet support a complete, dependable determination that a company meets all applicable DPDP requirements. The strongest implementation is breach-response preparation. The main weakness is that assessment completion can disagree with the company's inventory and operational records.

This is a review of software support for an organisational assessment. A company must still demonstrate its actual practices, contracts, notices, systems and operating controls. DPDP does not prescribe this application's questionnaire, scoring method, evidence format or integrations. The changes recommended below are product improvements for evaluating obligations; they are not all independently mandated software features.

## Official documents and limits of this review

| Document | Source and review status |
| --- | --- |
| DPDP Act, 2023 | [India Code PDF](https://www.indiacode.nic.in/bitstream/123456789/22037/1/a2023-22.pdf). Read the provisions relevant to Data Fiduciaries, rights and applicability. This copy states that it is updated to 19 November 2025. |
| Final DPDP Rules, 2025, G.S.R. 846(E) | [MeitY Gazette PDF](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf). Reviewed the English text for company-facing requirements, including conditional schedules. This is the final notification, not the January 2025 draft. |
| Rules corrigendum, G.S.R. 892(E) | [MeitY PDF](https://www.meity.gov.in/static/uploads/2025/12/3c7ebbae0e5456f493f486e6845df86b.pdf). Dated 10 December 2025, Gazette dated 11 December. Reviewed the corrections, including the completion of Rule 23's reference to the order. |
| Act commencement, G.S.R. 843(E) | [MeitY PDF](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf). Reviewed the staged commencement provisions. |
| Implementation update, 14 November 2026 | [Official MeitY/PIB announcement](https://www.pib.gov.in/PressReleaseIframePage.aspx?Lang=1&PRID=2336151&Reg=3). Confirms Consent Manager registration commenced on **13 November 2026**, while key Data Fiduciary duties, rights, inquiry and penalty provisions are scheduled for **13 May 2027**. |
| Removal of Difficulties Order, S.O. 5458(E), 2026 | The [official Gazette URL](https://egazette.gov.in/WriteReadData/2026/276885.pdf) could not be retrieved. A [third-party-hosted copy of the Gazette](https://dataprivacycouncil.in/assets/documents/dpdp-removal-of-difficulties-order-2026.pdf) was read. It identifies editorial changes concerning sections 9(1) and 10(2)(c)(ii). Its authenticity was not independently checked against an official download; record this source-verification limitation. |

The [Board website](https://dpbi.gov.in) was also inaccessible through the research tool. This review therefore does not establish a complete current inventory of Board procedures, individual designations, transfer restrictions, sector requirements or exemptions. No finding below assumes that an unlocated notification does not exist. Company-specific notification checks remain necessary. The local source-PDF folder contains source metadata, but no PDFs were present for hash verification during this review.

The dates above distinguish preparation for scheduled obligations from requirements already in force. Other applicable laws can impose separate current duties. Board staffing, salaries and internal procedure provisions are not treated as company product requirements.

## Coverage comparison

“Supported” means the app has a relevant workflow; it does not establish that the company performs it. “Partial” means important conditions or evidence remain manual or unstructured. References below point to the official documents listed above.

| Area / legal reference | What the app currently supports | Assessment result |
| --- | --- | --- |
| Scope and grounds — Act 2–4, 7 | Company profile, processing inventory, role rationale, purpose/ground fields and source review. | **Partial.** No complete purpose-by-control coverage check; a pending ground can coexist with completed review coverage. |
| Notice and consent — Act 5–6; Rule 3 | Notice versions, language field, scope snapshots, consent events, withdrawal destinations and confirmation records. | **Partial.** Notice text is not checked against individual content conditions. No dedicated pre-commencement notice rollout assessment. |
| Accuracy — Act 8(3) | Accuracy question, correction exercises and rights cases. | **Partial.** No structured register of decision/disclosure datasets and sampled quality results. |
| Processor responsibility — Act 8(1)–(2); Rule 6(1)(f) | Processor inventory, agreement references, safeguards and follow-up. | **Partial.** No reconciliation proving every scoped processor has a reviewed agreement and covered activities. |
| Security — Act 8(4)–(5); Rule 6 | Safeguard register, access/protection tests, monitoring and recovery prompts. | **Partial.** No individual assessment control for every Rule 6 safeguard; generic verified entries are possible. |
| Breach response — Act 8(6); Rule 7 | Classification, content requirements, awareness/deadline calculations, extension handling, drafts, delivery tracking and exercises. | **Strong preparation support.** Live delivery, company facts and current Board filing procedures still require verification. |
| Retention and erasure — Act 8(7)–(8), 12; Rule 8 and Third/Seventh Schedules | Purpose retention text, erasure jobs, legal holds, system/processor confirmations. | **Partial.** Statutory timing and schedule applicability are not calculated or checked. |
| Contact, access and grievance — Act 8(9)–(10), 11–13; Rules 9, 14 | Case assignment, verification, response, delivery confirmation, due dates and current-UI contact field. | **Partial.** Reply contents remain free text; legacy contact omission is accepted on import/export. The grievance target already rejects values above 90 days. |
| Nomination — Act 14; Rule 14 | Nomination request type, nominee reference and authority-review prompt. | **Partial.** No structured nomination lifecycle or activation evidence. |
| Children and lawful guardians — Act 9; Rules 10–12, Fourth Schedule | Applicability questions, consent-verification prompts and exception rationale. | **Partial.** No dedicated verification records tied to a consent event or condition-by-condition exception checks. |
| Significant Data Fiduciaries — Act 10; Rule 13 | Designation review, DPO/auditor guidance, DPIA risks, algorithm and transfer questions. | **Partial, conditional.** No designation-based audit calendar or structured Board-report evidence. |
| Transfers, exemptions, State/research processing — Act 7(b), 16–17; Rules 5, 13(4), 15–16, Second Schedule | Destinations and dated applicability/source reviews. | **Partial, conditional.** Order restrictions and retained duties are narrative decisions, not reconciled controls. |
| Government information requests — Act 36; Rule 23, Seventh Schedule | Generic evidence/findings can hold references. | **Missing dedicated assessment/workflow.** No specific authority, order, deadline, disclosure restriction or response record. |
| Registered Consent Manager — Act 6(8)–(9); Rule 4, First Schedule | Ordinary organisational notice/consent records. | **Outside current coverage.** These records do not make the app a registered Consent Manager or assess that separate role. |

## Priority findings and acceptance criteria

### F01 — High: readiness ignores operational contradictions

`assessmentBlockers` receives the assessment and inventory, not the full privacy workspace. The dashboard consequently cannot reconcile outstanding rights cases, safeguard findings, withdrawal confirmations or erasure work. The separate accountability view does expose several of these records.

**Reproduced:** a valid fictional workspace with an overdue grievance and a safeguard review marked `gap` still returned `Ready for management review` and zero assessment blockers. The wording is not a compliance certificate, but the omission undermines its usefulness for a company-wide review.

Evidence: [assessment.ts](../src/privacy/assessment.ts), line 87; [readiness.ts](../src/privacy/readiness.ts), line 62; [accountability.ts](../src/privacy/accountability.ts), line 14. The shared approval checks call the same blocker function in [assessment-review.mjs](../shared/assessment-review.mjs).

**Acceptance:** relevant unresolved operational items appear in the assessment and report with their source, owner and status. Distinguish genuine gaps from lawful holds, future targets and documented exceptions. Assessment approval cannot silently omit a known unresolved control gap. Refresh or revalidate affected conclusions when underlying records change.

### F02 — High: complete review coverage does not mean complete scope coverage

`detailedAnswerIssues` asks for at least one linked purpose per answer. It does not reconcile all purposes against the relevant questions. The inventory also allows draft purposes with a pending ground, empty owner and empty retention text.

**Reproduced:** two purposes in an organisation-wide snapshot, all answers linked only to the first, and the second with a pending ground still produced 100% reviewed-question coverage and no blockers. Separately, a question marked `verified` was accepted when both detailed tests were `not_applicable`.

Evidence: [assessmentDetail.ts](../src/privacy/assessmentDetail.ts), line 29; [model.ts](../src/privacy/model.ts), line 57; [assessment.ts](../src/privacy/assessment.ts), line 65.

**Acceptance:** introduce a purpose/control applicability matrix or explicit justified sampling scope. Report uncovered purposes and unresolved ground decisions. Separate passed, excluded and untested controls consistently. An all-excluded set of tests must not appear as verified implementation. Exclusions should identify their legal basis, facts and continuing duties; software should not invent those judgments.

### F03 — High: the catalogue is not a complete clause-level assessment

The catalogue contains 26 questions and 52 practical tests, with two tests for every topic irrespective of its complexity. The legal source reference lives on the parent question. This provides useful guidance but does not demonstrate coverage of every applicable subclause. The detailed requirements matrix in `docs/requirements.md` is specifically for breach intimation.

Evidence: [assessmentCatalog.ts](../src/privacy/assessmentCatalog.ts), lines 12 and 44; [requirements.md](requirements.md).

**Acceptance:** retain the single Assessment module, but add stable requirement IDs, precise citations, applicability conditions, commencement/source versions and distinct expected evidence. Include explicit security, notice, consent, accuracy, rights and conditional-duty tests. Map findings and company evidence to those IDs. Preserve historical assessments when the legal catalogue changes. Validate content with a qualified reviewer before representing it as comprehensive.

### F04 — High: notice completeness and transition readiness are not checked

The notice model uses a free-text `wording` field. A notice whose entire wording was `OK` passed the validator. That establishes a lack of content validation, not that an actual notice has been unlawfully published. Existing versions, language fields and grant/withdrawal records are useful foundations.

Evidence: [consent.ts](../src/privacy/consent.ts), lines 13 and 44; [privacyConsent.ts](../src/ui/privacyConsent.ts), line 20. Applicable references: Act 5, 6; Rule 3.

**Acceptance:** add reviewed fields/checks for itemised data, purposes/services, relevant routes and contacts, language access, necessity and consent-choice quality. Record publication and sampled delivery evidence. Add a separate assessment of existing customers' notices under section 5(2), without automatically assuming fresh consent is always required. Validate withdrawal ease and real downstream cessation; an uploaded JSON request alone is not proof of the person's choice.

### F05 — High: retention decisions rely entirely on manual dates

An erasure job has `rule`, `createdAt` and `dueAt`, but no structured processing date, statutory retention basis or inactivity-notice record. A next-day due date passed validation. This is not proof of unlawful deletion: the job creation date is not the data-processing date, and the app does not execute deletion. It demonstrates that the app cannot evaluate the legal retention decision.

Relevant rules distinguish Rule 6(1)(e)'s one-year security retention, Rule 8(3)'s minimum one-year processing records, and conditional Rule 8(1)–(2)/Third Schedule inactivity erasure with advance notice of at least 48 hours. The Third Schedule's three-year treatment is not a universal company retention period. See the [official Rules](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf).

Evidence: [retention.ts](../src/privacy/retention.ts), lines 22 and 46; [privacyRetention.ts](../src/ui/privacyRetention.ts), line 12.

**Acceptance:** capture applicable retention rules and dates, schedule/class thresholds, exceptions, holds, notice evidence and processor obligations. Explain calculated dates and conflicts to the reviewer. Require a reviewed retention decision before treating erasure as ready, and actual destination evidence before treating it as completed.

### F06 — High where applicable: conditional duties lack structured proof

Children, guardian, SDF, transfer and exemption reviews exist, but mostly as narrative records. Guidance already mentions India-based DPO arrangements, independent audits, a twelve-month SDF cycle and significant-observation reporting. Those details are not enforced by a dedicated schedule or completion record. Ordinary consent events do not contain parental/guardian verification bindings.

Evidence: [obligations.ts](../src/privacy/obligations.ts), lines 3 and 53; [assessment.ts](../src/privacy/assessment.ts), `ImpactAssessment`; [consent.ts](../src/privacy/consent.ts), `ConsentEvent`. Applicable references: Act 9–10, 16–17; Rules 10–13, 15–16.

**Acceptance:** tie applicability to each relevant activity and source. Record verification method, authority, date and evidence references; assess prohibited child-related activities and the precise limits of any exception. For an applicable SDF designation, capture its date, role appointments, recurring DPIA/data-audit completion and Board-report references. Separate country restrictions, foreign-state access requirements and any specified SDF localisation controls. Do not infer SDF designation from company size, require a statutory DPO for every company, or treat every overseas transfer as prohibited.

### F07 — Medium: rights workflow needs response-quality and legacy checks

The current UI requires business contact details for new responses, and grievance targets are constrained to 0–90 days. These capabilities should be retained. However, response content is otherwise free text, and a legacy response without contact details remains valid and exportable as `dpdp-rights-reply/1`.

Evidence: [rights.ts](../src/privacy/rights.ts), lines 36 and 84; [privacyRights.ts](../src/ui/privacyRights.ts), line 75. Applicable references: Act 11–14; Rules 9 and 14.

**Acceptance:** add an access-response checklist, reconciliation of recipients/disclosures, correction/erasure outcomes, nomination authority and publication evidence for the company's rights routes. Preserve historical imports while flagging incomplete replies before reuse. Keep the grievance period separate from internal targets for other request types; do not invent a universal 90-day deadline for all rights requests.

### F08 — Medium / scope dependent: specialist coverage and source updates

The catalogue has no dedicated government information-request control or Consent Manager role. The source page links the main documents and asks for human review, but it has no maintained record mapping later instruments to affected controls.

Evidence: [assessmentCatalog.ts](../src/privacy/assessmentCatalog.ts); [assessment-sources.html](../public/guide/assessment-sources.html). Applicable references: Act 36/Rule 23 and, only for that separate role, Act 6(8)–(9)/Rule 4/First Schedule.

**Acceptance:** add a conditional government-request assessment with authority/order review, permitted disclosure, deadline and response evidence. Explicitly identify whether Consent Manager assessment is supported or outside scope; do not apply its registration obligations indiscriminately to ordinary companies. Maintain a dated source register with amendment impacts and unresolved verification items, including the 2026 Order discussed above.

## Evidence and deployment considerations

Evidence versions, expiry checks, supersession, findings, dependencies, reassessment and encrypted backups are already present. Local names and sign-offs are self-reported. File fingerprints identify bytes but do not establish that a control works. The separately configured shared service adds certificate-based identities, role checks and server-recorded approvals; that is different from the running static preview.

Company deployment, identity administration, recovery, evidence access and actual processor/system connections were not validated in this review. A company can supply externally maintained evidence and manual operating controls; an automated connector is not a universal legal requirement. Departmental assignments also do not by themselves create departmental access restrictions.

## Verification performed

- Inspected the current catalogue, assessment/blocker logic, inventory, consent, rights, retention, safeguards, conditional obligations, accountability, relevant UI and shared approval integration.
- Re-ran **55 existing tests across 11 files**, covering assessment/readiness, privacy workflows, deadlines, commencement, content and traceability: all passed. Passing these tests confirms tested software behavior, not legal compliance.
- Ran **six additional audit probes** using fictional records: the observations in F01, F02, F04, F05 and F07 were reproduced. These probes deliberately confirm current limitations; they are not assertions that those limitations are acceptable.
- Audit probe sources and results are in ignored local files: `tmp/dpdp-review-check.ts`, `tmp/dpdp-review-check.test.ts`, `tmp/dpdp-review.config.mjs` and `tmp/dpdp-review-observations.json`. Re-run with Node 22 using `node scripts/run-vitest.mjs run --config tmp/dpdp-review.config.mjs`.
- No production source, UI behavior, deployment or company records were changed during this review. This report is the review deliverable.

## Recommended implementation order

1. Resolve F01–F02 so that scope gaps and existing operational problems cannot disappear behind completed questionnaire coverage.
2. Expand the clause-level catalogue and integrate the notice, retention and safeguard checks in F03–F05.
3. Add applicable conditional-duty and response-quality controls in F06–F08, retaining supported non-applicability decisions.
4. Re-run an end-to-end fictional company assessment and review a real organisation's evidence before relying on a readiness conclusion.

Keep these capabilities inside **Assessment**, linked to the existing operational registers. The intended outcome is a traceable explanation of what applies, what was tested, what evidence supports it and what remains unresolved.

## Implementation follow-up — 5 December 2026

The following software changes have been implemented inside Assessment, using catalogue `2026-12-05.3`:

| Finding | Implemented response |
| --- | --- |
| F01 — Operational consistency | Scoped reconciliation of rights, safeguards, destination consent state, erasure work and conditional reviews. Gaps block both local and shared approval; future work and holds are separately identified. Reports and suggested actions include the gaps. |
| F02 — Activity coverage | Non-empty inventory for in-scope companies; every question must cover or explicitly exclude every scoped activity. Exclusions require legal basis, retained duties and current evidence. |
| F03 — Clause coverage | 41 clause-specific checks added to the 52 practical tests, with stable IDs, citations, applicability, scheduled phases, source references and expected evidence. Prior catalogues remain readable and require reassessment for current approval. |
| F04 — Notice and consent | Structured notice completeness, choice and legacy-notice rollout review; exact operational notice/version binding; review invalidation when linked contents change; destination-level withdrawal reconciliation. |
| F05 — Retention | Separate Rule 6/8 decisions, calendar-year minimum calculations, conditional Third Schedule thresholds/inactivity/notice dates, holds and other-law basis. Erasure dataset/job review reconciles targets and dispatch with minimum retention. |
| F06 — Conditional duties | Dedicated SDF designation/appointment/cycle records, parent/guardian evidence and consent bindings, processor review, transfer restrictions and controls. Applicable clause checks retain activity-level exceptions and duties. |
| F07 — Rights quality | Access/recipient, correction/erasure, nomination/activation, grievance-period and actual response-contact checks. Legacy incomplete responses remain readable and are flagged. |
| F08 — Specialist scope and sources | Government-request authority/deadline/disclosure/receipt records; dated source register and amendment-impact actions; Consent Manager operation explicitly requires a separate specialist assessment. |

These are product controls for reviewing company evidence, not a conclusion that an organisation complies. The source register is manually maintained, later instruments and sector-specific obligations require review, and the official-copy verification limitation for the 2026 Order remains disclosed. The software does not inspect company systems or independently validate evidence, deliver notices or erase data. Company deployment and real operational integrations remain outside this local implementation.

Validation includes the complete automated suite (222 passing tests across 36 files), type checks, all three production builds and the full browser suite (183 passing checks). Browser checks exercise mobile layouts, review records, retention previews, sign-off, PDF/CSV/calendar exports, encrypted recovery and authenticated shared workflows without unexpected external requests or CSP errors. The new regression tests in `tests/assessmentReconciliation.test.ts` cover operational gaps, activity exclusions, exact notice binding, per-destination consent state, retention minima/thresholds, holds, SDF cycles, verification timing, restricted disclosure and rights quality. Original audit probes above remain historical observations and should not be interpreted as current acceptance tests. See [the updated Assessment guide](ASSESSMENT.md) for the operating workflow and limits.
