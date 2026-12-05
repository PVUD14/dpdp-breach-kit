import { describe, expect, it } from "vitest";
import { assessmentBlockers, assessmentReport, assessmentCsv, validateAssessments, reassess } from "../src/privacy/assessment";
import { assessmentRecordBlockers, operationalAssessmentIssues } from "../src/privacy/assessmentReconciliation";
import { readinessDashboard, generateImprovementPlan } from "../src/privacy/readiness";
import { detailedAnswerIssues } from "../src/privacy/assessmentDetail";
import { recordBinding, recordIssues, retentionCalculation, sdfCycle, addCalendarYears } from "../src/privacy/assessmentRecords";
import { captureNoticeScope } from "../src/privacy/consent";
import { validatePrivacyWorkspace, type PrivacyWorkspace } from "../src/privacy/model";
import { completeReviewFixture, reviewWorkspace, reviewRecord, reviewToday as today, reviewPurpose } from "./assessmentFixtures";

describe("requirements and operational reconciliation", () => {
  it("requires the full workspace and blocks a known safeguard gap and overdue grievance", () => {
    const w: PrivacyWorkspace = reviewWorkspace(), run = w.assessments![0]!;
    expect(validatePrivacyWorkspace(w)).toBeNull();
    expect(assessmentBlockers(run, today, w.inventory, false, w)).toEqual([]);
    expect(assessmentBlockers(run, today, w.inventory)).toContain("Open the full privacy workspace to reconcile operational records before approval.");
    w.rightsCases = [{ request: { format: "dpdp-rights-request/1", id: "case", kind: "grievance", subjectRef: "fictional", service: "Support", details: "Exercise", nomineeRef: "", createdAt: "2026-08-01T00:00:00Z" }, receivedAt: "2026-08-01T00:00:00Z", targetDays: 30, events: [] }];
    w.safeguards = { controls: [{ id: "control", purposeId: "p1", owner: "IT", processor: "", responsibility: "Access", control: "Revoke access", contractRef: "", due: "2027-01-01", createdAt: "2026-12-01T00:00:00Z" }],
      reviews: [{ id: "review", controlId: "control", role: "Tester", at: "2026-12-02T00:00:00Z", outcome: "gap", finding: "Revoked account still active", evidence: "Exercise", due: "2027-01-01", incidentId: "", actionId: "" }] };
    expect(validatePrivacyWorkspace(w)).toBeNull();
    expect(readinessDashboard(run, today, w.inventory, w)).toMatchObject({ status: "Needs action", criticalGaps: 1 });
    expect(assessmentBlockers(run, today, w.inventory, false, w).join("\n")).toContain("Response overdue");
    expect(assessmentReport(run, today, undefined, w.inventory, w)).toContain("Revoked account still active");
    expect(assessmentCsv(run, today, w.inventory, w)).toContain("Operational item");
    expect(generateImprovementPlan(run, today, w.inventory, w).findings.some(f => f.questionId === "security" && f.severity === "critical")).toBe(true);
  });

  it("keeps future work visible and ignores requests demonstrably outside a selected scope", () => {
    const w: PrivacyWorkspace = reviewWorkspace(), run = w.assessments![0]!;
    w.rightsCases = [{ request: { format: "dpdp-rights-request/1", id: "future", kind: "access", subjectRef: "fictional", service: "Support", details: "", nomineeRef: "", createdAt: today + "T00:00:00Z" }, receivedAt: today + "T00:00:00Z", targetDays: 10, events: [] }];
    expect(operationalAssessmentIssues(run, today, w)[0]?.state).toBe("follow_up");
    expect(assessmentBlockers(run, today, w.inventory, false, w)).toEqual([]);
    w.rightsCases[0]!.request.service = "Another service";
    expect(operationalAssessmentIssues(run, today, w)).toEqual([]);
  });

  it("requires complete purpose coverage and evidence for an exclusion", () => {
    const run = completeReviewFixture(), answer = run.answers[0]!;
    run.inventoryScope!.purposes.push({ ...reviewPurpose, id: "p2", purpose: "Analytics", ground: "pending", groundReference: "" });
    expect(detailedAnswerIssues(run, answer, today).join("\n")).toContain("Analytics: cover this activity");
    expect(assessmentRecordBlockers(run, today).join("\n")).toContain("Analytics: resolve and evidence the processing ground");
    answer.purposeExclusions = [{ purposeId: "p2", legalBasis: "Fictional legal basis", reason: "Reviewed facts", retainedDuties: "General safeguards", evidenceIds: ["pack"] }];
    expect(detailedAnswerIssues(run, answer, today)).toEqual([]);
    answer.purposeExclusions[0]!.evidenceIds = [];
    expect(detailedAnswerIssues(run, answer, today).length).toBeGreaterThan(0);
    answer.checks!.forEach(c => c.result = "not_applicable");
    expect(detailedAnswerIssues(run, answer, today)).toContain("A verified answer needs a passed test. Use reviewed not-applicable for an entirely excluded control set.");
    answer.status = "not_applicable"; answer.purposeIds = [];
    answer.purposeExclusions = run.inventoryScope!.purposes.map(p => ({ purposeId: p.id, legalBasis: "Fictional applicability review", reason: "Scope reviewed", retainedDuties: "Reassess on change", evidenceIds: ["pack"] }));
    expect(detailedAnswerIssues(run, answer, today)).toEqual([]);
  });

  it("binds notice reviews to exact versions and flags missing completeness evidence", () => {
    const w: PrivacyWorkspace = reviewWorkspace(), run = w.assessments![0]!;
    w.inventory[0]!.ground = "consent"; run.inventoryScope!.purposes = structuredClone(w.inventory);
    w.consent = { notices: [{ id: "notice", purposeId: "p1", version: "1", language: "English", wording: "OK", operator: "Privacy", at: today + "T00:00:00Z", issuedScope: captureNoticeScope(w.inventory[0]!) }], events: [], deliveries: [] };
    expect(assessmentRecordBlockers(run, today, w).some(i => i.includes("notice and consent quality"))).toBe(true);
    const r = reviewRecord("notice", "notice", { itemisedData: "Sampled fields", purposes: "Support", standalone: "Wording reviewed", withdrawalRoute: "Test route", rightsRoute: "Test route", boardRoute: "Reviewed information", contact: "Office", languages: "Language access exercise", publication: "Publication evidence", delivery: "Presentation evidence", necessity: "Reviewed fields", choice: "Tested choices", legacy: "not_applicable", legacyBasis: "No pre-commencement grants" });
    r.binding = recordBinding(r, w); run.records!.push(r);
    expect(recordIssues(run, r, today, w)).toEqual([]);
    w.consent.notices[0]!.wording = "Changed after the review";
    expect(recordIssues(run, r, today, w).join("\n")).toContain("changed or was removed");
    r.values["rightsRoute"] = "";
    expect(validateAssessments([run])).toContain("Rights and grievance routes");
  });

  it("reconciles withdrawal confirmation without treating a newer confirmed grant as a failed old grant", () => {
    const w: PrivacyWorkspace = reviewWorkspace(), run = w.assessments![0]!;
    w.consent = { notices: [{ id: "n", purposeId: "p1", version: "1", language: "English", wording: "Fictional", operator: "Privacy", at: "2026-11-01T00:00:00Z" }], events: [], deliveries: [] };
    const base = { format: "dpdp-consent-request" as const, subjectRef: "sample", noticeId: "n", operator: "Privacy", evidence: "Fictional", destinations: ["CRM"] };
    w.consent.events.push({ ...base, id: "grant", action: "grant", at: "2026-11-02T00:00:00Z", recordedAt: "2026-11-02T00:00:00Z" }, { ...base, id: "withdraw", action: "withdraw", at: "2026-11-03T00:00:00Z", recordedAt: "2026-11-03T00:00:00Z" });
    expect(operationalAssessmentIssues(run, today, w).filter(i => i.state === "gap")).toHaveLength(1);
    w.consent.events.push({ ...base, destinations: ["New CRM"], id: "new-grant", action: "grant", at: "2026-11-04T00:00:00Z", recordedAt: "2026-11-04T00:00:00Z" });
    expect(operationalAssessmentIssues(run, today, w).filter(i => i.state === "gap")).toHaveLength(1);
    w.consent.events.pop();
    w.consent.deliveries.push({ eventId: "withdraw", destination: "CRM", status: "confirmed", at: "2026-11-04T00:00:00Z", reference: "Receipt" });
    expect(operationalAssessmentIssues(run, today, w)).toEqual([]);
  });

  it("keeps archived and older signed rounds readable without counting them as current reviews", () => {
    const run = completeReviewFixture(), source = run.records![0]!;
    source.status = "archived"; source.archiveReason = "Replaced in a later review";
    expect(validateAssessments([run])).toBeNull();
    expect(assessmentRecordBlockers(run, today).some(i => i.endsWith("/ act."))).toBe(true);
    const next = reassess(run, "new", today); expect(next.records![0]!.status).toBe("archived");
    expect(next.records![1]!.status).toBe("draft");
    const legacy = completeReviewFixture(); legacy.catalogVersion = "2026-12-05.2"; delete legacy.records;
    legacy.answers.forEach(a => { a.checks = a.checks!.filter(c => !c.id.startsWith("law-")); });
    legacy.signoff = { reviewer: "Old reviewer", date: today, note: "Historical review" };
    expect(validateAssessments([legacy])).toBeNull();
    expect(assessmentBlockers(legacy, today)).toContain("Start a reassessment using the current question catalogue.");
  });
});

describe("retention and conditional review decisions", () => {
  it("checks one-year minima, leap anniversaries and conditional inactivity thresholds", () => {
    const r = completeReviewFixture().records!.find(r => r.kind === "retention")!;
    expect(retentionCalculation(r, today).minimumUntil).toBe("2027-12-04T18:30:00.000Z");
    r.values["eraseAt"] = "2026-12-06T00:00:00+05:30";
    expect(retentionCalculation(r, today).issues).toContain("Proposed erasure precedes a recorded legal retention minimum.");
    expect(addCalendarYears("2028-02-29T09:30:00+05:30", 1)).toBe("2029-02-28T04:00:00.000Z");
    Object.assign(r.values, { schedule: "gaming", schedulePurpose: "covered", users: "4999999", lastInteractionAt: "2027-05-01T00:00:00+05:30", purposeEndsAt: "", eraseAt: "2030-05-13T00:00:00+05:30" });
    expect(retentionCalculation(r, today).inactivityAt).toBeNull();
    r.values["users"] = "5000000";
    const plan = retentionCalculation(r, today);
    expect(plan.inactivityAt).toBe("2030-05-12T18:30:00.000Z"); expect(plan.noticeBy).toBe("2030-05-10T18:30:00.000Z");
    expect(plan.issues).toEqual([]);
    expect(retentionCalculation(r, "2030-05-12").issues.join("\n")).toContain("advance notice is due");
    Object.assign(r.values, { purposeEndsAt: "2027-12-05T00:00:00+05:30", eraseAt: "2027-12-05T00:00:00+05:30" });
    expect(retentionCalculation(r, today).candidateAt).toBe("2027-12-04T18:30:00.000Z");
    expect(retentionCalculation(r, "2030-05-12").issues.join("\n")).not.toContain("advance notice is due");
  });

  it("requires reviewed hold authority and reconciles each erasure dataset with its minimum", () => {
    const w: PrivacyWorkspace = reviewWorkspace(), run = w.assessments![0]!, plan = run.records!.find(r => r.kind === "retention")!;
    w.erasureJobs = [{ id: "job", purposeId: "p1", requestId: "", scopeRef: "dataset", rule: "Reviewed policy", createdAt: "2026-12-01T00:00:00Z", dueAt: "2027-12-05T00:00:00+05:30", owner: "Ops", targets: ["CRM"], events: [{ kind: "hold", target: "", at: "2026-12-02T00:00:00Z", role: "Legal", reference: "Authority" }] }];
    expect(operationalAssessmentIssues(run, today, w)[0]?.state).toBe("hold");
    expect(assessmentRecordBlockers(run, today, w).join("\n")).toContain("active erasure hold needs");
    plan.reference = "dataset"; Object.assign(plan.values, { hold: "active", holdBasis: "Reviewed legal authority", holdReview: "2027-01-01" });
    expect(assessmentRecordBlockers(run, today, w)).toEqual([]);
    w.erasureJobs[0]!.dueAt = "2026-12-06T00:00:00Z";
    expect(assessmentRecordBlockers(run, today, w).join("\n")).toContain("precedes the reviewed minimum");
  });

  it("checks SDF cycle dates, appointment evidence and reporting after completed work", () => {
    const r = reviewRecord("governance", "roles", { designation: "designated", designationBasis: "Fictional order", designatedOn: "2026-05-13", cycleStart: "2026-05-13", dpo: "Appointment", dpoLocation: "India", reporting: "Board and grievances", auditor: "Independent appointment", cyclePlan: "Plan and earlier-cycle evidence", consentManager: "not_operating", consentManagerBasis: "Scope review" });
    expect(sdfCycle(r, today)).toEqual({ due: "2027-05-13", issues: [] });
    r.values["dpiaCompleted"] = "2026-11-01";
    expect(sdfCycle(r, today).issues.join("\n")).toContain("significant-observation");
    r.values["boardReport"] = "Report receipt"; r.values["cycleStart"] = "2026-06-01";
    expect(sdfCycle(r, today).issues.join("\n")).toContain("designation anniversary");
    r.values["cycleStart"] = "2026-05-13"; r.values["dpoLocation"] = "Outside India";
    expect(sdfCycle(r, today).issues.join("\n")).toContain("India-based DPO");
  });

  it("checks guardian timing, source-change actions and restricted government disclosure", () => {
    const run = completeReviewFixture(), guardian = run.records!.find(r => r.kind === "verification")!;
    guardian.values["verifiedAt"] = today + "T02:00:00+05:30";
    expect(recordIssues(run, guardian, today).join("\n")).toContain("precede or accompany");
    const source = run.records![0]!; source.values["change"] = "open";
    expect(recordIssues(run, source, today).join("\n")).toContain("source-change actions");
    source.values["change"] = "resolved"; source.values["actionEvidence"] = "Resolved change"; source.values["affectedQuestions"] = "unknown";
    expect(validateAssessments([run])).toContain("known question IDs");
    const request = run.records!.find(r => r.kind === "government")!; request.values["disclosure"] = "permission_pending";
    expect(recordIssues(run, request, today).join("\n")).toContain("written permission");
  });

  it("validates response content and actual contact before relying on imported replies", () => {
    const w: PrivacyWorkspace = reviewWorkspace(), run = w.assessments![0]!;
    const r = reviewRecord("rights", "case", { kind: "access", route: "Published route", identity: "Authority check", contact: "Office contact", outcome: "Tested", nomineeActivation: "not_applicable", delivery: "Receipt" });
    expect(recordIssues(run, r, today, w).join("\n")).toContain("processing summary");
    Object.assign(r.values, { processingSummary: "Reconciled", recipients: "Reconciled" });
    expect(recordIssues(run, r, today, w)).toEqual([]);
    r.values["kind"] = "grievance"; r.values["grievanceDays"] = "91";
    expect(recordIssues(run, r, today, w).join("\n")).toContain("0 to 90");
    r.values["kind"] = "nomination"; r.values["nomineeActivation"] = "activated"; r.values["nominationAuthority"] = "Nomination";
    expect(recordIssues(run, r, today, w).join("\n")).toContain("activation evidence");
  });
});
