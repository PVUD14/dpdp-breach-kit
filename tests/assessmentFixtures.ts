import { newAssessment, emptyAnswer, type AssessmentRun } from "../src/privacy/assessment";
import { assessmentQuestions, controlsForQuestion } from "../src/privacy/assessmentCatalog";
import { legalSources } from "../src/privacy/assessmentLaw";
import { emptyAssessmentRecord, type AssessmentRecordKind, type AssessmentRecord } from "../src/privacy/assessmentRecords";
import { emptyPrivacyWorkspace } from "../src/privacy/model";

export const reviewToday = "2026-12-05";
export const reviewPurpose = { id: "p1", serviceId: "svc", serviceName: "Support", purpose: "Respond", ground: "legitimate_use" as const,
  groundReference: "Fictional section 7(a) decision", categories: ["contact"], ownerRole: "Ops", systems: ["CRM"], processors: [], destinations: ["India"], retention: "Reviewed case policy" };
export function reviewRecord(kind: AssessmentRecordKind, reference: string, values: Record<string,string> = {}): AssessmentRecord {
  const r = emptyAssessmentRecord(kind);
  r.id = "record-" + kind + "-" + reference; r.reference = reference; r.purposeId = ["notice", "processor", "retention", "verification", "rights", "transfer"].includes(kind) ? "p1" : "";
  Object.assign(r.values, values);
  Object.assign(r, { status: "reviewed", evidenceIds: ["pack"], reviewer: "Fictional reviewer", reviewedOn: reviewToday, reviewDue: "2027-02-01" });
  return r;
}
export function completeReviewFixture(): AssessmentRun {
  const run = newAssessment("assessment-1", reviewToday);
  Object.assign(run.profile, { organisation: "Fictional Works", scope: "Customer support", owner: "Privacy lead", role: "fiduciary", roleBasis: "Fictional activity review",
    nextReview: "2027-03-01", sourceReference: "Source review 1", sourceReviewedOn: reviewToday, sourceReviewDue: "2027-02-01" });
  run.inventoryScope = { mode: "organisation", rationale: "Synthetic complete scope for software tests", purposes: [structuredClone(reviewPurpose)] };
  run.evidenceItems = [{ id: "pack", title: "Fictional test pack", reference: "Repository-1", version: "1", owner: "Evidence owner", recordedOn: reviewToday, reviewDue: "2027-02-01", sha256: "a".repeat(64), supersedes: "" }];
  run.answers = assessmentQuestions.map(q => ({ ...emptyAnswer(q.id), status: "verified", notes: "Fictional review", evidence: "Review-pack", evidenceVersion: "1",
    evidenceDate: reviewToday, evidenceDue: "2027-02-01", reviewer: "Reviewer", reviewedOn: reviewToday, reviewNote: "Synthetic evidence supports this test",
    purposeIds: ["p1"], checks: controlsForQuestion(q.id).map(c => ({ id: c.id, result: "pass", testedBy: "Tester", testedOn: reviewToday,
      observation: "Fictional exercise", evidenceIds: ["pack"], legalBasis: "Activity-specific legal review", retainedDuties: "General duties retained" })) }));
  Object.assign(run.dpia, { applicability: "not_required", basis: "Fictional designation review", decision: "approved", reviewer: "Privacy reviewer", reviewedOn: reviewToday, reviewDue: "2027-02-01" });
  run.records = [
    ...legalSources.slice(0, 4).map(s => reviewRecord("source", s.id, { url: s.url, version: s.version, verification: "verified", effectiveOn: "2027-05-13", affectedQuestions: "scope,schedule", impact: "Fictional source and applicability review", change: "no_change", actionEvidence: "" })),
    reviewRecord("governance", "roles", { designation: "not_designated", designationBasis: "Fictional notification review", consentManager: "not_operating", consentManagerBasis: "Separate service not operated" }),
    reviewRecord("retention", "policy", { rule6: "applies", rule6Basis: "Fictional scope", securityFrom: reviewToday + "T00:00:00+05:30", rule8: "applies", rule8Basis: "Fictional scope", processedAt: reviewToday + "T00:00:00+05:30",
      purposeEndsAt: reviewToday + "T00:00:00+05:30", schedule: "not_applicable", schedulePurpose: "not_applicable", scheduleBasis: "Fictional class review", hold: "none", eraseAt: "2027-12-05T00:00:00+05:30", processorPlan: "Verify destinations and backups" }),
    ...["parent", "guardian"].map(type => reviewRecord("verification", type, { type, method: "Fictional authorised exercise", authority: "Authority/age check evidence", verifiedAt: reviewToday + "T00:00:00+05:30", processingAt: reviewToday + "T01:00:00+05:30", consentProof: "Fictional grant", safeguards: "Fictional controls exercise" })),
    reviewRecord("government", "exercise", { exercise: "exercise", authority: "Fictional authority and purpose review", scope: "Fictional order", receivedAt: reviewToday + "T00:00:00+05:30", dueAt: "2026-12-06T00:00:00+05:30", restricted: "yes", recipients: "Authorised fictional officer", disclosure: "none", status: "responded", respondedAt: reviewToday + "T01:00:00+05:30", receipt: "Fictional exercise result" }),
  ];
  return run;
}
export const reviewWorkspace = (run = completeReviewFixture()) => ({ ...emptyPrivacyWorkspace(), inventory: structuredClone(run.inventoryScope?.purposes ?? []), assessments: [run] });
