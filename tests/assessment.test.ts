import { describe, expect, it } from "vitest";
import { controlsForQuestion } from "../src/privacy/assessmentCatalog";
import { approvedVersionUrl, findingEvidenceIssue, inventoryScopeChanged, invalidateAssessmentReviews } from "../src/privacy/assessmentDetail";
import { assessmentBlockers, assessmentCalendar, assessmentCsv, assessmentReport, assessmentSummary, changeAssessmentProfile,
  emptyAnswer, newAssessment, reassess, validateAssessments, type AssessmentAnswer, type AssessmentFinding, type AssessmentRun } from "../src/privacy/assessment";
import { emptyPrivacyWorkspace, parsePrivacyWorkspace, validatePrivacyWorkspace } from "../src/privacy/model";
import { accountability } from "../src/privacy/accountability";
import { completeReviewFixture, reviewWorkspace } from "./assessmentFixtures";

const today = "2026-12-05";
const evidenceItem = { id: "pack", title: "Test pack", reference: "Repository-1", version: "1", owner: "Evidence owner", recordedOn: today,
  reviewDue: "2027-02-01", sha256: "a".repeat(64), supersedes: "" };
function withDetails(run: AssessmentRun) {
  run.inventoryScope = { mode: "organisation", rationale: "Organisation-wide initial review; no processing inventory yet", purposes: [] };
  run.evidenceItems = [structuredClone(evidenceItem)]; return run;
}
function verified(questionId = "scope"): AssessmentAnswer {
  return { ...emptyAnswer(questionId), status: "verified", notes: "Scope reviewed", evidence: "Review-pack", evidenceVersion: "1",
    evidenceDate: today, evidenceDue: "2027-02-01", reviewer: "Independent review", reviewedOn: today, reviewNote: "Evidence supports the answer",
    purposeIds: [], checks: controlsForQuestion(questionId).map(c => ({ id: c.id, result: "pass", testedBy: "Tester", testedOn: today, observation: "Supported outcome", evidenceIds: ["pack"], legalBasis: "Reviewed activity-specific basis", retainedDuties: "Continuing duties reviewed" })) };
}
function ready(): AssessmentRun {
  return completeReviewFixture();
}
const finding: AssessmentFinding = { id: "finding-1", questionId: "scope", title: "Confirm service scope", severity: "high", owner: "Operations",
  due: "2026-12-10", status: "open", action: "Review service register", closureEvidence: "", verifiedBy: "", verifiedOn: "" };

describe("organisation assessment", () => {
  it("counts missing questions and expires reviewed evidence without presenting a compliance score", () => {
    const empty = withDetails(newAssessment("a", today));
    expect(assessmentSummary(empty, today)).toMatchObject({ total: 26, unassessed: 26, coverage: 0 });
    empty.answers = [verified(), { ...verified("notice"), status: "not_applicable" }];
    empty.answers[1]!.checks!.forEach(c => c.result = "not_applicable");
    expect(assessmentSummary(empty, today)).toMatchObject({ verified: 1, excluded: 1, unassessed: 24, coverage: 8 });
    expect(assessmentSummary(empty, "2027-02-01")).toMatchObject({ verified: 0, excluded: 0, pending: 2, coverage: 0 });
    expect(assessmentBlockers(empty, today).length).toBeGreaterThan(0);
  });

  it("round trips new assessments and still accepts old workspace backups", () => {
    const old = emptyPrivacyWorkspace();
    expect(parsePrivacyWorkspace(JSON.stringify(old))).toEqual(old);
    const w = { ...old, assessments: [ready()] };
    expect(validatePrivacyWorkspace(w)).toBeNull();
    expect(parsePrivacyWorkspace(JSON.stringify(w))).toEqual(w);
    expect(validatePrivacyWorkspace({ ...w, assessments: [{ ...ready(), injected: true }] })).toBeTruthy();
  });

  it("requires reasons and evidence review for verified and non-applicable answers", () => {
    for (const status of ["verified", "not_applicable"] as const) {
      const run = withDetails(newAssessment("a", today)); run.answers = [{ ...verified(), status }];
      if (status === "not_applicable") run.answers[0]!.checks!.forEach(c => c.result = "not_applicable");
      expect(validateAssessments([run])).toBeNull();
      for (const patch of [{ evidence: "" }, { evidenceVersion: "" }, { notes: "" }, { reviewer: "" }, { reviewNote: "" },
        { reviewedOn: "2026-02-30" }, { evidenceDate: "2026-12-06" }, { evidenceDue: today }, { questionId: "unknown" }, { extra: true }]) {
        expect(validateAssessments([{ ...run, answers: [{ ...run.answers[0], ...patch }] }])).toBeTruthy();
      }
      expect(validateAssessments([{ ...run, answers: [run.answers[0], run.answers[0]] }])).toBeTruthy();
    }
  });

  it("rejects corrupt nested imports, duplicate rounds and broken round links", () => {
    const run = ready();
    for (const patch of [{ profile: null }, { findings: [null] }, { answers: [null] }, { dpia: { ...run.dpia, risks: [null] } },
      { previousId: "unknown" }, { id: "../../path" }, { signoff: {} }, { catalogVersion: "" }]) {
      expect(validateAssessments([{ ...run, ...patch }])).toBeTruthy();
    }
    expect(validateAssessments([run, run])).toBeTruthy();
    expect(validateAssessments([{ ...run, profile: { ...run.profile, nextReview: "2026-01-01" } }])).toBeTruthy();
    expect(validateAssessments([{ ...run, dpia: { ...run.dpia, risks: [{ id: "r" }] } }])).toBeTruthy();
  });

  it("requires independent action closure and does not auto-verify its related answer", () => {
    const run = ready(); run.findings = [finding];
    expect(assessmentBlockers(run, today)).toContain("Verify and close the assessment findings.");
    run.findings = [{ ...finding, status: "closed" }];
    expect(validateAssessments([run])).toBeTruthy();
    run.findings[0] = { ...finding, status: "closed", closureEvidence: "Review 4", verifiedBy: " operations ", verifiedOn: today };
    expect(validateAssessments([run])).toBeTruthy();
    run.findings[0].verifiedBy = "Independent reviewer";
    expect(validateAssessments([run])).toBeNull();
    run.answers[0]!.status = "gap";
    expect(assessmentBlockers(run, today)).toContain("Resolve every unanswered question, gap and outstanding evidence review.");
  });

  it("restricts repository permalinks to an explicitly approved HTTPS project path on import", () => {
    const run = withDetails(newAssessment("a", today));
    const baseUrl = "https://records.example.test/pilot/", repo = { baseUrl, approvedBy: "Records owner", approvedOn: today };
    const item = run.evidenceItems![0]!;
    item.repositoryUrl = baseUrl + "versions/1/case%20review";
    expect(validateAssessments([run])).toMatch(/approved HTTPS repository/);
    run.evidenceRepositories = [repo];
    const workspace = { ...emptyPrivacyWorkspace(), assessments: [run] };
    expect(parsePrivacyWorkspace(JSON.stringify(workspace))).toEqual(workspace);
    for (const url of [baseUrl, baseUrl + "../external/1", baseUrl + "%2E%2E/external/1", baseUrl + "dir%2fother",
      baseUrl + "%252fother", baseUrl + "1?download=private", baseUrl + "1#secret", "https://records.example.test/pilot-other/v1",
      "https://records.example.test.example.org/pilot/v1", "https://person@records.example.test/pilot/v1", "javascript:void(0)"]) {
      expect(approvedVersionUrl(url, [repo]), url).toBe(false);
    }
    for (const repos of [[repo, repo], [{ ...repo, approvedBy: "" }], [{ ...repo, approvedOn: "2026-02-30" }],
      [{ ...repo, baseUrl: "http://records.example.test/pilot/" }], [{ ...repo, baseUrl: baseUrl.slice(0, -1) }], [null]]) {
      expect(validateAssessments([{ ...run, evidenceRepositories: repos }])).toMatch(/repository/);
    }
  });

  it("links a finding to exact evidence versions, preserves the audit trail and blocks signing stale closure proof", () => {
    const run = withDetails(newAssessment("a", today));
    run.findings = [{ ...finding, evidenceIds: ["pack"], status: "closed", verifiedBy: "Reviewer", verifiedOn: today }];
    expect(validateAssessments([run])).toBeNull();
    const f = run.findings[0]!;
    for (const ids of [["other-run"], ["pack", "pack"], ["pack", null], [], {}]) {
      expect(validateAssessments([{ ...run, findings: [{ ...f, evidenceIds: ids }] }])).toBeTruthy();
    }
    expect(validateAssessments([{ ...run, findings: [{ ...f, verifiedOn: "2026-12-04" }] }])).toMatch(/closure verification/);
    expect(validateAssessments([{ ...run, findings: [{ ...f, verifiedOn: evidenceItem.reviewDue }] }])).toMatch(/closure verification/);
    expect(assessmentCsv(run, today).split("\r\n").find(row => row.startsWith('"Finding"'))).toContain('"pack"');
    expect(assessmentReport(run, today)).toContain("evidenceIds: pack");
    expect(findingEvidenceIssue(run, f.evidenceIds, today, today)).toBeNull();
    run.evidenceItems!.push({ ...evidenceItem, id: "pack2", version: "2", recordedOn: "2026-12-07", supersedes: "pack" });
    expect(validateAssessments([run])).toBeNull();
    expect(assessmentBlockers(run, today).join(" ")).not.toContain("finding's linked evidence");
    expect(assessmentBlockers(run, "2026-12-07").join(" ")).toContain("finding's linked evidence");
    expect(findingEvidenceIssue(run, ["pack2"], "2026-12-07", "2026-12-07")).toBeNull();
    expect(findingEvidenceIssue(run, ["pack2"], "2026-12-07", evidenceItem.reviewDue)).toBeTruthy();
  });

  it("enforces DPIA approval narrative and resolved risk evidence", () => {
    const run = ready(); run.dpia.applicability = "required";
    expect(validateAssessments([run])).toBeTruthy();
    Object.assign(run.dpia, { processing: "Support", purposes: "Respond", necessity: "Alternatives reviewed", dataFlows: "Service to processor", consultation: "Workshop reference" });
    run.dpia.risks = [{ id: "risk-1", description: "Wrong recipient", impact: 4, likelihood: 3, mitigation: "", residualImpact: 4, residualLikelihood: 1,
      owner: "Operations", decision: "open", evidence: "" }];
    expect(validateAssessments([run])).toBeTruthy();
    Object.assign(run.dpia.risks[0]!, { decision: "mitigated", mitigation: "Recipient check", evidence: "Test 1" });
    expect(validateAssessments([run])).toBeNull();
    run.dpia.risks[0]!.impact = 0;
    expect(validateAssessments([run])).toBeTruthy();
  });

  it("blocks premature sign-off and retains completed rounds during reassessment", () => {
    const run = ready();
    expect(assessmentBlockers(run, today, reviewWorkspace(run).inventory, false, reviewWorkspace(run))).toEqual([]);
    run.signoff = { reviewer: "Accountable reviewer", date: today, note: "Reviewed the recorded scope" };
    expect(validateAssessments([run])).toBeNull();
    const backdated = structuredClone(run); backdated.answers[0]!.reviewedOn = "2026-12-06";
    expect(validateAssessments([backdated])).toContain("Sign-off cannot precede");
    const next = reassess(run, "round-2", "2027-01-01");
    expect(validateAssessments([run, next])).toBeNull();
    expect(next.answers.every(a => a.status === "implemented" && !a.reviewer)).toBe(true);
    expect(next.dpia.decision).toBe("draft"); expect(next.signoff).toBeNull();
    expect(run.signoff).not.toBeNull(); expect(run.answers[0]!.status).toBe("verified");
    next.signoff = { reviewer: "Reviewer", date: "2027-01-01", note: "Premature" };
    expect(validateAssessments([run, next])).toContain("Cannot sign off");
  });

  it("invalidates approvals after scope changes and does not silently exclude questions", () => {
    const run = ready(); run.answers[0]!.status = "not_applicable";
    run.signoff = { reviewer: "Reviewer", date: today, note: "Reviewed" };
    const changed = changeAssessmentProfile(run, { ...run.profile, scope: "Another service" });
    expect(changed.signoff).toBeNull(); expect(changed.dpia.decision).toBe("draft");
    expect(changed.answers[0]!.status).toBe("unassessed"); expect(changed.answers[1]!.status).toBe("implemented");
    expect(changed.answers[1]!.reviewer).toBe("");
  });

  it("shows outstanding rounds on accountability and avoids counting a superseded round twice", () => {
    const previous = newAssessment("previous", today), next = reassess(previous, "next", today);
    const data = accountability({ ...emptyPrivacyWorkspace(), assessments: [previous, next] }, null, Date.parse(today + "T00:00:00Z"));
    expect(data.find(g => g.unit === "assessments")?.rows.map(r => r.id)).toEqual(["next"]);
    expect(data.find(g => g.unit === "assessments")?.rows[0]?.details).toContain("26 not assessed");
  });

  it("exports full reports, neutralises spreadsheet formulas and preserves calendar content", () => {
    const run = ready(); run.answers[0]!.notes = ' \t=HYPERLINK("bad")'; run.findings = [finding];
    const text = assessmentReport(run, today, newAssessment("old", today));
    expect(text).toContain("DATA PROTECTION IMPACT ASSESSMENT"); expect(text).toContain("Previous round: Not assessed");
    expect(text).toContain("Confirm service scope"); expect(text).toContain("not a legal compliance score");
    const csv = assessmentCsv(run, today);
    expect(csv).toContain('"\' \t=HYPERLINK(""bad"")"'); expect(csv).toContain('"Finding"');
    run.title = "Review, " + "आ".repeat(60) + "\nBEGIN:VEVENT";
    const calendar = assessmentCalendar(run, today);
    expect(calendar).toContain("BEGIN:VCALENDAR"); expect(calendar).toContain("TRIGGER:-P1D");
    expect(calendar.replaceAll("\r\n ", "")).toContain("\\nBEGIN:VEVENT");
    for (const line of calendar.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it("requires every detailed control, real evidence links and scoped purposes", () => {
    const run = ready();
    expect(run.answers.flatMap(a => a.checks ?? [])).toHaveLength(93);
    for (const patch of [{ checks: [] }, { checks: [{ ...run.answers[0]!.checks![0], id: "notice.1" }] },
      { checks: run.answers[0]!.checks!.map(c => ({ ...c, result: "fail" })) },
      { checks: run.answers[0]!.checks!.map(c => ({ ...c, evidenceIds: ["missing"] })) }, { purposeIds: ["unknown"] }]) {
      expect(validateAssessments([{ ...run, answers: [{ ...run.answers[0], ...patch }] }])).toBeTruthy();
    }
    const purpose = { id: "p1", serviceId: "svc", serviceName: "Support", purpose: "Respond", ground: "legitimate_use" as const, groundReference: "Fictional reviewed ground", categories: ["contact"], ownerRole: "Ops", systems: ["CRM"], processors: [], destinations: ["India"], retention: "Case policy" };
    run.inventoryScope!.purposes = [purpose];
    run.answers.forEach(a => a.purposeIds = []);
    expect(validateAssessments([run])).toContain("cover this activity or record its evidenced exclusion");
    run.answers.forEach(a => a.purposeIds = ["p1"]);
    expect(validateAssessments([run])).toBeNull();
    expect(inventoryScopeChanged(run, [{ ...purpose, systems: ["New CRM"] }])).toBe(true);
    expect(assessmentBlockers(run, today, [{ ...purpose, systems: ["New CRM"] }])).toContain("Processing inventory changed. Refresh the assessment scope and review affected controls.");
    run.signoff = { reviewer: "Lead", date: today, note: "Reviewed snapshot" };
    expect(validatePrivacyWorkspace({ ...emptyPrivacyWorkspace(), inventory: [{ ...purpose, systems: ["New CRM"] }], assessments: [run] })).toBeNull();
  });

  it("retains evidence versions and invalidates decisions referencing superseded or expired evidence", () => {
    const run = ready();
    run.evidenceItems!.push({ ...evidenceItem, id: "pack2", version: "2", supersedes: "pack" });
    expect(validateAssessments([run])).toContain("superseded");
    const pending = invalidateAssessmentReviews(run);
    expect(validateAssessments([pending])).toBeNull();
    expect(pending.evidenceItems).toHaveLength(2);
    expect(assessmentSummary(run, today).verified).toBe(0);
    for (const patch of [{ sha256: "bad" }, { supersedes: "missing" }, { version: "1" }, { reference: "another" }, { reviewDue: today }]) {
      expect(validateAssessments([{ ...pending, evidenceItems: [evidenceItem, { ...pending.evidenceItems![1], ...patch }] }])).toBeTruthy();
    }
    const expired = ready(); expired.evidenceItems![0]!.reviewDue = "2026-12-06";
    expect(assessmentSummary(expired, "2026-12-06").verified).toBe(0);
  });

  it("reads signed historical catalogues and requires the new catalogue on reassessment", () => {
    const old = ready(); old.catalogVersion = "2026-12-05.1"; delete old.evidenceItems; delete old.inventoryScope; delete old.records;
    old.answers.forEach(a => { delete a.checks; delete a.purposeIds; });
    old.signoff = { reviewer: "Lead", date: today, note: "Historical review" };
    expect(validateAssessments([old])).toBeNull();
    expect(assessmentBlockers(old, today)).toContain("Start a reassessment using the current question catalogue.");
    const next = reassess(old, "new-round", today);
    expect(next.catalogVersion).toBe("2026-12-05.3");
    expect(validateAssessments([old, next])).toBeNull();
    expect(assessmentBlockers(next, today).length).toBeGreaterThan(0);
  });

  it("does not count future reviewer decisions as current evidence", () => {
    const run = ready(); run.answers[0]!.reviewedOn = "2026-12-06";
    expect(assessmentSummary(run, today).verified).toBe(25);
    run.profile.sourceReviewedOn = "2026-12-06";
    expect(assessmentBlockers(run, today)).toContain("Assessment and review decisions cannot be dated in the future.");
    expect(validateAssessments([{ ...ready(), evidenceItems: null }])).toBeTruthy();
  });
});
